export type ParticleType = 'mist' | 'snow' | 'rain' | 'petals' | 'fireflies'
export interface PoetryScene {
  id: string
  name: string
  quote: string
  author: string
  title: string
  fullText: string
  palette: { skyStart: string; skyEnd: string; land: string; water: string; glow: string; accent: string }
  terrainType: 'pine-ridges' | 'snow-river' | 'bamboo-hills' | 'rolling-hills' | 'tidal-sea'
  celestialType: 'full-moon' | 'overcast' | 'warm-moon' | 'sea-moon'
  particleType: ParticleType
}

export const poetryScenes: readonly PoetryScene[] = [
  {
    id: 'autumn-moon', name: '松月秋夜', title: '山居秋暝', author: '王维',
    quote: '明月松间照，清泉石上流。',
    fullText: '空山新雨后，天气晚来秋。\n明月松间照，清泉石上流。\n竹喧归浣女，莲动下渔舟。\n随意春芳歇，王孙自可留。',
    palette: { skyStart: '#191624', skyEnd: '#494456', land: '#51465b', water: '#252333', glow: '#ecdac7', accent: '#cfbfd4' },
    terrainType: 'pine-ridges', celestialType: 'full-moon', particleType: 'mist',
  },
  {
    id: 'river-snow', name: '寒江独雪', title: '江雪', author: '柳宗元',
    quote: '孤舟蓑笠翁，独钓寒江雪。',
    fullText: '千山鸟飞绝，万径人踪灭。\n孤舟蓑笠翁，独钓寒江雪。',
    palette: { skyStart: '#141c28', skyEnd: '#3c515e', land: '#526370', water: '#273644', glow: '#c9d6dc', accent: '#d5e3e8' },
    terrainType: 'snow-river', celestialType: 'overcast', particleType: 'snow',
  },
  {
    id: 'spring-rain', name: '春夜细雨', title: '春夜喜雨', author: '杜甫',
    quote: '随风潜入夜，润物细无声。',
    fullText: '好雨知时节，当春乃发生。\n随风潜入夜，润物细无声。\n野径云俱黑，江船火独明。\n晓看红湿处，花重锦官城。',
    palette: { skyStart: '#141e23', skyEnd: '#374d4c', land: '#3d5453', water: '#233333', glow: '#becdc0', accent: '#b8cfc3' },
    terrainType: 'bamboo-hills', celestialType: 'overcast', particleType: 'rain',
  },
  {
    id: 'falling-blossom', name: '桂落空山', title: '鸟鸣涧', author: '王维',
    quote: '人闲桂花落，夜静春山空。',
    fullText: '人闲桂花落，夜静春山空。\n月出惊山鸟，时鸣春涧中。',
    palette: { skyStart: '#231925', skyEnd: '#55404a', land: '#604c55', water: '#392a36', glow: '#f1c89f', accent: '#e8c48e' },
    terrainType: 'rolling-hills', celestialType: 'warm-moon', particleType: 'petals',
  },
  {
    id: 'sea-moon', name: '沧海潮月', title: '春江花月夜', author: '张若虚',
    quote: '春江潮水连海平，海上明月共潮生。',
    fullText: [
      '春江潮水连海平，海上明月共潮生。', '滟滟随波千万里，何处春江无月明！',
      '江流宛转绕芳甸，月照花林皆似霰。', '空里流霜不觉飞，汀上白沙看不见。',
      '江天一色无纤尘，皎皎空中孤月轮。', '江畔何人初见月？江月何年初照人？',
      '人生代代无穷已，江月年年望相似。', '不知江月待何人，但见长江送流水。',
      '白云一片去悠悠，青枫浦上不胜愁。', '谁家今夜扁舟子？何处相思明月楼？',
      '可怜楼上月徘徊，应照离人妆镜台。', '玉户帘中卷不去，捣衣砧上拂还来。',
      '此时相望不相闻，愿逐月华流照君。', '鸿雁长飞光不度，鱼龙潜跃水成文。',
      '昨夜闲潭梦落花，可怜春半不还家。', '江水流春去欲尽，江潭落月复西斜。',
      '斜月沉沉藏海雾，碣石潇湘无限路。', '不知乘月几人归，落月摇情满江树。',
    ].join('\n'),
    palette: { skyStart: '#141a2c', skyEnd: '#35435e', land: '#37445d', water: '#263248', glow: '#e5e1ce', accent: '#c5cddd' },
    terrainType: 'tidal-sea', celestialType: 'sea-moon', particleType: 'fireflies',
  },
]
