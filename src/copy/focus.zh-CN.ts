/**
 * 「最想看什么」。选中的词会进 core/outline 的 focusWords 加权，
 * 所以 value 必须含有某个专题的关键词 —— 由 core/__tests__/digest.test.ts 盯着。
 */
export const FOCUS_OPTIONS: { label: string; value: string }[] = [
  { label: '性格为人', value: '性格' },
  { label: '事业财运', value: '事业、财帛' },
  { label: '感情人际', value: '感情、人际' },
  { label: '学习思考', value: '学习、思考' },
  { label: '行动力', value: '执行、行动' },
  { label: '家宅根基', value: '家宅、根基' },
]

export const FOCUS_HINT = '可多选，解读会往这几处多写一些；不选就按你最突出的特征来写'
