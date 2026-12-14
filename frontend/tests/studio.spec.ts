import { expect, test } from '@playwright/test'
import { poetryScenes } from '../src/data/poetryScenes'
test('历史作品仍可编辑、修订、恢复、生成、试听、导出与管理', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const old = await (await request.post('/api/projects', { data: {
    poem: { title: '听雪验收', original_text: '千山鸟飞绝，万径人踪灭。\n孤舟蓑笠翁，独钓寒江雪。' },
    user_requirements: { music_style: '室内乐' },
  } })).json()
  await page.goto('/#/project/' + old.id)
  await page.getByRole('link', { name: '返回作品库' }).click()
  await expect(page.getByRole('heading', { name: '作品库', exact: true })).toBeVisible()
  await page.getByRole('link', { name: '打开听雪验收' }).click()
  await page.getByRole('button', { name: '解析诗词并规划' }).click()
  await expect(page.getByLabel('诗意概述', { exact: true })).toHaveValue(/孤舟|千山/)
  await page.getByRole('button', { name: '音乐规划', exact: true }).click()
  await page.getByLabel('速度 BPM', { exact: true }).fill('86')
  await page.getByRole('button', { name: '锁定速度 BPM', exact: true }).click()
  await expect(page.getByRole('button', { name: '确认并冻结规划' })).toBeDisabled()
  await page.getByRole('button', { name: '保存修改', exact: true }).click()
  await page.getByLabel('告诉规划助手你想怎样演绎').fill('速度 99 BPM，古筝和钢琴，温柔的思念')
  await page.getByRole('button', { name: '按要求修改' }).click()
  await expect(page.getByText('已保护的字段', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '音乐规划', exact: true }).click()
  await expect(page.getByLabel('速度 BPM', { exact: true })).toHaveValue('86')
  await expect(page.getByLabel('配器', { exact: true })).toHaveValue('古筝\n钢琴')
  await page.getByRole('button', { name: '版本历史', exact: true }).click()
  await page.getByRole('button', { name: '恢复此版' }).last().click()
  await page.getByRole('button', { name: '版本历史', exact: true }).click()
  await page
    .locator('.version-row')
    .filter({ hasText: '第 3 版' })
    .getByRole('button', { name: '恢复此版' })
    .click()
  await page.getByRole('button', { name: '确认并冻结规划' }).click()
  await expect(page.getByRole('button', { name: '提交音乐生成' })).toBeEnabled()
  await page.getByRole('button', { name: '解析与规划', exact: true }).click()
  await page.getByLabel('诗意概述', { exact: true }).fill('一段未保存的解析')
  await expect(page.getByRole('button', { name: '确认与生成', exact: true })).toBeDisabled()
  await page.reload()
  await expect(page.getByLabel('诗意概述', { exact: true })).toHaveValue('一段未保存的解析')
  await page.getByRole('button', { name: '放弃未保存修改' }).click()
  await page.getByRole('button', { name: '确认与生成', exact: true }).click()
  await expect(page.getByRole('button', { name: '提交音乐生成' })).toBeEnabled()
  await page.getByRole('button', { name: '提交音乐生成' }).click()
  await page.reload()
  const audio = page.locator('audio')
  await expect(audio).toBeVisible({ timeout: 12000 })
  await expect.poll(() => audio.evaluate((el) => (el as HTMLAudioElement).duration)).toBe(2)
  await audio.evaluate(async (element) => {
    const el = element as HTMLAudioElement
    await el.play()
    el.currentTime = 0.55
    el.pause()
  })
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: '下载测试音' }).click()
  expect((await file).suggestedFilename()).toMatch(/^mock-tone.*wav$/)
  await page.getByLabel('导出时包含音频').check()
  const zip = page.waitForEvent('download')
  await page.getByRole('link', { name: '导出作品' }).click()
  expect((await zip).suggestedFilename()).toMatch(/\.zip$/)
  await page.getByRole('link', { name: '诗乐工坊首页' }).click()
  await page.getByRole('link', { name: '管理收藏' }).click()
  await page.getByLabel('搜索作品').fill('听雪验收')
  await expect(page.getByRole('heading', { name: '听雪验收' })).toBeVisible()
  await page.getByRole('button', { name: '删除听雪验收' }).click()
  await page.getByRole('button', { name: '保留作品' }).click()
  await page.getByRole('button', { name: '删除听雪验收' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByRole('heading', { name: '听雪验收' })).toHaveCount(0)
  expect(errors).toEqual([])
})
test('长曲任务等待服务回复时显示原任务进度，历史提交可核对', async ({ page, request }) => {
  const created = await request.post('/api/projects', { data: {
    poem: { title: '时长检查', original_text: '空山不见人，但闻人语响。' }, user_requirements: { audio_duration: 180 },
  } })
  const url = '/api/projects/' + (await created.json()).id
  const planned = await (await request.post(url + '/analyze')).json()
  const p = await (await request.post(url + '/confirm', { data: { version_id: planned.head } })).json()
  const original = '前奏15秒。音轨长度控制在15秒内。'
  p.current.plan.generation_spec.caption = original
  p.current.note.payload.prompt = original
  p.current.display_caption = '前奏15秒。音轨长度控制在180秒内。'
  const job = { id: 'local-recording', version_id: p.head, mode: 'local', model: 'acestep-v15-turbo',
    created: p.updated, asset_id: null, payload: p.current.note.payload, error: '' }
  let running = true
  const services = await (await request.get('/api/services')).json()
  await page.route('**/api/services', route => route.fulfill({ json: {
    ...services, ace_mode: 'local', ace_online: false, ace_busy: running,
  } }))
  await page.route('**' + url, route => route.fulfill({ json: {
    ...p, state: running ? 'GENERATING' : 'FAILED',
    jobs: [{ ...job, state: running ? 'RUNNING' : 'FAILED', result: { progress: 0.58 } }],
  } }))
  await page.goto('/#/project/' + p.id + '/generate')
  await expect(page.getByText('3:00（180 秒）', { exact: true })).toBeVisible()
  await expect(page.getByText(p.current.display_caption, { exact: true })).toBeVisible()
  await expect(page.getByText('58%', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /查看模型连接/ })).toBeVisible()
  await expect(page.getByText(/工作室会继续查询任务进度/)).toBeVisible()
  await expect(page.getByRole('link', { name: '启动指引' })).toHaveCount(0)
  await page.getByText('查看提交给 ACE-Step 的参数').click()
  await expect(page.locator('details[open] pre')).toContainText(original)
  running = false
  await page.reload()
  await expect(page.getByRole('link', { name: '启动指引' })).toBeVisible()
  await expect(page.getByText(/本地音乐服务未连接/)).toBeVisible()
  await request.delete(url)
})

test('手机海报、诗名填入、诗词选集与模型配置', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto('/')
  await expect(page.locator('.poster-verse h1')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('button', { name: '《江雪》' }).click()
  await expect(page.getByText('退出工坊', { exact: true })).toHaveCount(0)
  const power = page.getByRole('button', { name: '关闭服务' })
  await power.click()
  await page.getByRole('button', { name: '留在工坊' }).click()
  await expect(page.getByLabel('创作灵感')).toHaveValue('《江雪》')
  await power.click()
  await page.getByRole('button', { name: '确认关闭' }).click()
  await expect(page.getByRole('heading', { name: '已退出诗乐工坊' })).toBeVisible()
  await page.getByRole('link', { name: '重新进入工坊' }).click()
  await expect(page.getByLabel('创作灵感')).toHaveValue('《江雪》')
  await page.getByRole('link', { name: '管理收藏' }).click()
  await page.getByRole('link', { name: '诗词选集', exact: true }).click()
  await page.getByRole('link', { name: '返回作品库' }).click()
  await page.getByRole('link', { name: '返回主页' }).click()
  await page.getByRole('button', { name: '开始创作' }).click()
  await expect(page.getByText('AI 音乐制作人', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /查看模型连接/ }).click()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /查看模型连接/ }).click()
  await page.getByRole('link', { name: '模型配置', exact: true }).click()
  await expect(page.getByRole('heading', { name: '模型连接' })).toBeVisible()
  await page.getByRole('link', { name: '返回当前创作' }).click()
  await expect(page.getByLabel('给制作人留言')).toBeVisible()
  await page.goto('/#/poems')
  await page.getByLabel('搜索诗词').fill('江雪')
  await page.getByRole('button', { name: /江雪/ }).click()
  await expect(page.getByLabel('创作灵感')).toHaveValue('《江雪》')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
test('通过浏览器完成三组对照、盲听和评分导出', async ({ page, request }) => {
  let p = await (
    await request.post('/api/projects', {
      data: { poem: { title: '盲听验收', original_text: '明月照我还。' } },
    })
  ).json()
  const url = '/api/projects/' + p.id
  p = await (await request.post(url + '/analyze')).json()
  p = await (
    await request.post(url + '/revise', {
      data: { version_id: p.head, instruction: '改成爵士，钢琴和古筝' },
    })
  ).json()
  await request.post(url + '/confirm', { data: { version_id: p.head } })
  await page.goto('/#/research')
  await page.getByLabel('已确认的作品').selectOption(p.id)
  await page.getByRole('button', { name: '预览三组方案' }).click()
  await page.getByRole('button', { name: '确认三组方案并开始生成' }).click()
  await expect(page.getByRole('heading', { name: '盲听室' })).toBeVisible()
  for (let i = 0; i < 3; i++) {
    await expect(page.locator('audio')).toBeVisible({ timeout: 12000 })
    if (i === 0) {
      const rating = page.getByRole('group', { name: '诗意契合度' }).getByLabel('4', { exact: true })
      await rating.check()
      await page.getByRole('link', { name: '返回听评实验' }).click()
      await page.getByRole('button', { name: /盲听验收.*已评/ }).click()
      await expect(rating).toBeChecked()
    }
    for (const dim of ['诗意契合度', '情感表达', '风格符合度', '歌词适配度', '整体音乐性']) {
      await page.getByRole('group', { name: dim }).getByLabel('4', { exact: true }).check()
    }
    await page.getByRole('button', { name: '保存样本评分' }).click()
    await expect(page.locator('.sample-row').filter({ hasText: '已评分' })).toHaveCount(i + 1)
  }
  await expect(page.getByText(/全部评分已保存，组别已揭示/)).toBeVisible()
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: 'CSV', exact: true }).click()
  expect((await file).suggestedFilename()).toMatch(/\.csv$/)
  await page.getByRole('link', { name: '返回听评实验' }).click()
  await page.getByRole('link', { name: '返回主页' }).click()
  await expect(page.getByLabel('创作灵感')).toBeVisible()
  await request.delete(url)
})

test('五境、诗名与刷新联动，隐藏标签及静态模式均停绘', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()) })
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.classList.contains('scene-particles')) {
        const data = document.documentElement.dataset
        data.scenePaints = String(Number(data.scenePaints || 0) + 1)
      }
      original.apply(this, args)
    }
  })
  await page.goto('/')
  await expect(page).toHaveTitle(/诗乐工坊/)
  const poster = page.locator('.poster-scene'), current = page.locator('.scene-backdrop').last()
  const first = await poster.getAttribute('data-scene')
  await page.reload()
  await expect(poster).not.toHaveAttribute('data-scene', first!)
  const paints = () => page.evaluate(() => Number(document.documentElement.dataset.scenePaints))
  const live = async () => {
    const before = await paints()
    await expect.poll(paints).toBeGreaterThan(before)
  }
  const still = async () => {
    const before = await paints()
    await page.waitForTimeout(180)
    expect(await paints()).toBe(before)
  }
  await live()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(current).toHaveAttribute('data-motion', 'paused')
  await still()
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await live()
  const switcher = page.getByRole('button', { name: '换一境' })
  await switcher.click()
  await expect(page.locator('.scene-backdrop')).toHaveCount(2)
  await expect(page.locator('.scene-backdrop')).toHaveCount(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(current).toHaveAttribute('data-motion', 'paused')
  await still()
  const seen = new Set<string>()
  for (let i = 0; i < poetryScenes.length; i++) {
    const id = await poster.getAttribute('data-scene')
    const scene = poetryScenes.find(s => s.id === id)!
    expect(await page.evaluate(() => localStorage.getItem('lastSceneId'))).toBe(id)
    seen.add(scene.id)
    await expect(current.locator(':scope > *')).toHaveCount(4)
    await expect(page.locator('.poster-source cite')).toHaveText('唐 · ' + scene.author + '《' + scene.title + '》')
    await page.getByRole('button', { name: scene.quote }).click()
    await expect(page.getByLabel('创作灵感')).toHaveValue('《' + scene.title + '》')
    await expect(page.getByLabel('创作灵感')).toBeFocused()
    if (scene.id === 'sea-moon') {
      for (const viewport of [{ width: 320, height: 568 }, { width: 650, height: 500 }, { width: 1920, height: 720 }]) {
        await page.setViewportSize(viewport)
        const clear = await poster.evaluate(el => el.querySelector('.verse-line')!.getBoundingClientRect().top
          >= el.querySelector('.moon-disc')!.getBoundingClientRect().bottom)
        expect(clear).toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
      }
      await page.setViewportSize({ width: 1440, height: 900 })
    }
    await switcher.click()
  }
  expect(seen.size).toBe(5)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await live()
  await page.getByRole('link', { name: '听评实验', exact: true }).click()
  await expect(poster).toHaveCount(0)
  await still()
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)
  expect(errors).toEqual([])
})
