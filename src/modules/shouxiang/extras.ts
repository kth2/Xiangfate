/**
 * 三大主线以外的掌纹。
 *
 * 程序先在各自该在的位置描一条，像不像、有没有，由人来定 ——
 * 这些纹细，同一只手摊平与弯着，深浅能差很多（实拍过：命运线一张很深、一张几乎不见）。
 *
 * 除命运线（古称玉柱纹）外，这些名目多出自近代与西洋掌书，不是《神相全编》里的，所以不挂古籍出处。
 */

import type { P2 } from '@/core/geom'
import type { Classic, PalmLineName } from '@/core/types'

export interface ExtraSpec {
  id: string
  name: string
  /** 有这条纹时的说法 */
  label: string
  /** 在手上怎么找 */
  where: string
  meaning: string
  source: Classic | null
  /** 比例坐标：x 0 拇指侧 → 1 小指侧；y 0 指根 → 1 腕部 */
  path: P2[]
  /** 往两边找多宽；没有就不自动描，只摆出位置 */
  reach?: number
  /** 古籍六线之一 */
  line?: PalmLineName
}

const P = (a: [number, number][]): P2[] => a.map(([x, y]) => ({ x, y }))

export const EXTRAS: ExtraSpec[] = [
  { id: 'fate', name: '命运线', label: '命运线可见', where: '掌心竖着往中指走的一条', line: '命运线', source: '神相全编', reach: 0.1,
    meaning: '有主心骨，认准一行能走远，靠自己立业',
    path: P([[0.48, 0.27], [0.5, 0.38], [0.53, 0.52], [0.55, 0.68], [0.55, 0.84]]) },
  { id: 'sun', name: '太阳线', label: '太阳线可见', where: '往无名指走的竖线，多半短，在感情线上下', line: '太阳线', source: null, reach: 0.06,
    meaning: '有才气，出得了名，做的事有人看见',
    path: P([[0.64, 0.46], [0.635, 0.34], [0.625, 0.24], [0.615, 0.12]]) },
  { id: 'marriage', name: '婚姻线', label: '婚姻线可见', where: '小指下方、手掌侧边的短横线，握一下拳更清楚', line: '婚姻线', source: null, reach: 0.05,
    meaning: '情缘有着落，动了真心就会认真。这说的是缘分，不是已经结了婚',
    path: P([[0.88, 0.22], [0.82, 0.22], [0.74, 0.225]]) },
  { id: 'children', name: '子女线', label: '子女线可见', where: '婚姻线上面几条很短的竖纹', source: null,
    meaning: '跟晚辈有缘，肯为孩子花心思。不是命中有几个孩子',
    path: P([[0.82, 0.13], [0.82, 0.17], [0.82, 0.21]]) },
  { id: 'health', name: '健康线', label: '健康线可见', where: '从手腕中间斜着往小指走的一条', source: null, reach: 0.07,
    meaning: '掌书以没有这条为好；有，主操劳，身体先喊累，吃睡要上心。这不是诊断，手上看不出病',
    path: P([[0.55, 0.82], [0.62, 0.68], [0.69, 0.53], [0.76, 0.39]]) },
  { id: 'noble', name: '贵人线', label: '贵人线可见', where: '生命线内侧，跟它并排走的一条', source: null, reach: 0.045,
    meaning: '难处有人拉一把，底气也足，跌倒爬得起来',
    path: P([[0.3, 0.42], [0.36, 0.52], [0.39, 0.64], [0.38, 0.76]]) },
  { id: 'venus', name: '金星带', label: '金星带可见', where: '感情线上方，从食指到小指下面的一道弧', source: null, reach: 0.045,
    meaning: '感受比人敏，重情，有魅力，也容易被情绪牵着走',
    path: P([[0.31, 0.12], [0.39, 0.165], [0.5, 0.18], [0.61, 0.165], [0.69, 0.13]]) },
  { id: 'travel', name: '旅行线', label: '旅行线可见', where: '小指那一侧的掌边，靠下的短横纹', source: null, reach: 0.06,
    meaning: '坐不住，走动多，离开老家反而有发展',
    path: P([[0.82, 0.62], [0.75, 0.625], [0.67, 0.635]]) },
  { id: 'cross', name: '神秘十字', label: '神秘十字可见', where: '智慧线和感情线中间，单独一个十字', source: null,
    meaning: '直觉强，对玄学、宗教有缘，第六感常比道理先到',
    path: P([[0.46, 0.255], [0.54, 0.325], [0.5, 0.29], [0.54, 0.255], [0.46, 0.325]]) },
  { id: 'jupiter', name: '木星环', label: '木星环可见', where: '食指根部下面，半圈围着的弧线', source: null,
    meaning: '看人准，会教人，说话有人听',
    path: P([[0.22, 0.14], [0.26, 0.185], [0.32, 0.185], [0.37, 0.12]]) },
  { id: 'wrist', name: '手腕线', label: '手腕线清楚', where: '手腕上横着的一圈圈，看最上面那条完不完整', source: null,
    meaning: '最上面一条完整，主根基稳，出身的底子靠得住',
    path: P([[0.28, 0.965], [0.45, 0.985], [0.62, 0.965]]) },
]
