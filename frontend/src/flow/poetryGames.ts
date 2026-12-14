// Each clue is the neighbouring line, so a round can be solved from the poem itself.
export const verses = [
  ['山居秋暝', '王维', '明月松间照', '清泉石上流'],
  ['江雪', '柳宗元', '孤舟蓑笠翁', '独钓寒江雪'],
  ['静夜思', '李白', '举头望明月', '低头思故乡'],
  ['春晓', '孟浩然', '夜来风雨声', '花落知多少'],
  ['鹿柴', '王维', '空山不见人', '但闻人语响'],
  ['登鹳雀楼', '王之涣', '白日依山尽', '黄河入海流'],
  ['相思', '王维', '红豆生南国', '春来发几枝'],
  ['鸟鸣涧', '王维', '月出惊山鸟', '时鸣春涧中'],
  ['竹里馆', '王维', '深林人不知', '明月来相照'],
  ['宿建德江', '孟浩然', '野旷天低树', '江清月近人'],
  ['枫桥夜泊', '张继', '月落乌啼霜满天', '江枫渔火对愁眠'],
  ['早发白帝城', '李白', '两岸猿声啼不住', '轻舟已过万重山'],
  ['山行', '杜牧', '停车坐爱枫林晚', '霜叶红于二月花'],
  ['夜雨寄北', '李商隐', '何当共剪西窗烛', '却话巴山夜雨时'],
  ['望庐山瀑布', '李白', '飞流直下三千尺', '疑是银河落九天'],
  ['滁州西涧', '韦应物', '春潮带雨晚来急', '野渡无人舟自横'],
  ['泊船瓜洲', '王安石', '春风又绿江南岸', '明月何时照我还'],
  ['题西林壁', '苏轼', '不识庐山真面目', '只缘身在此山中'],
] as const
export const cleanLine = (value: string) => value.replace(/[^\p{Script=Han}]/gu, '')
export function scoreLine(answer: string, guess: string) {
  const marks = Array<string>(guess.length).fill('absent')
  const counts = new Map<string, number>()
  Array.from(answer).forEach((letter, i) => {
    if (guess[i] === letter) marks[i] = 'exact'
    else counts.set(letter, (counts.get(letter) ?? 0) + 1)
  })
  Array.from(guess).forEach((letter, i) => {
    const left = counts.get(letter) ?? 0
    if (marks[i] === 'absent' && left > 0) {
      marks[i] = 'near'
      counts.set(letter, left - 1)
    }
  })
  return marks
}
export function drawIndex(size: number, previous = -1) {
  if (previous < 0) return Math.floor(Math.random() * size)
  return (previous + 1 + Math.floor(Math.random() * (size - 1))) % size
}
export const flowerKeys = ['月', '山', '风', '春', '夜', '江', '人', '花', '雨']
export const markNames: Record<string, string> = { exact: '字位相合', near: '字对位异', absent: '句中无字' }
