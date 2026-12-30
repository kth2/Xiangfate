/**
 * 历史记录持久化。
 *
 * ⚠️ 隐私红线：schema 里**没有**图像字段，也没有关键点坐标字段。
 * 这不是约定，是类型层面的保证 —— 想存图都存不进去。
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { AnalysisEnvelope, AnalysisType } from '@/core/types'

export interface HistoryRecord {
  id: string
  type: AnalysisType
  createdAt: number
  /** 结构化特征 —— 不含图像、不含坐标。几张合看时，这里是合出来的那份 */
  envelope: AnalysisEnvelope
  /** 几张合看时，每张照片各自的结果（同样只有数字）。只有一张时不写 */
  photos?: AnalysisEnvelope[]
  /** 流年「先对过去」里用户答的：段首岁数 → 说中没有 */
  checks?: Record<number, boolean>
  /** 用户自己起的名字，如「我 · 十二月」。可选，旧记录没有 */
  label?: string
  /** 已过 guard 的报告正文。空串 = 只有本地结果，还没生成过 AI 解读 */
  report: string
  /** 多轮追问 */
  followUps: { question: string; answer: string; at: number }[]
}

interface XiangfateDB extends DBSchema {
  history: {
    key: string
    value: HistoryRecord
    indexes: { 'by-created': number; 'by-type': AnalysisType }
  }
}

const DB_NAME = 'xiangfate'
const VERSION = 1

let dbPromise: Promise<IDBPDatabase<XiangfateDB>> | null = null

function db() {
  if (!dbPromise) {
    dbPromise = openDB<XiangfateDB>(DB_NAME, VERSION, {
      upgrade(d) {
        const store = d.createObjectStore('history', { keyPath: 'id' })
        store.createIndex('by-created', 'createdAt')
        store.createIndex('by-type', 'type')
      },
    })
  }
  return dbPromise
}

export async function saveRecord(rec: HistoryRecord): Promise<void> {
  const d = await db()
  await d.put('history', rec)
}

/** 没有才存。报告页一打开就调它，不能把已有的解读与追问盖掉 */
export async function saveRecordIfAbsent(rec: HistoryRecord): Promise<void> {
  const d = await db()
  const tx = d.transaction('history', 'readwrite')
  if (!(await tx.store.get(rec.id))) await tx.store.put(rec)
  await tx.done
}

export async function updateRecord(
  id: string,
  patch: Partial<Pick<HistoryRecord, 'report' | 'label' | 'envelope' | 'photos' | 'checks'>>,
): Promise<void> {
  const d = await db()
  const tx = d.transaction('history', 'readwrite')
  const rec = await tx.store.get(id)
  if (rec) await tx.store.put({ ...rec, ...patch })
  await tx.done
}

export async function listRecords(type?: AnalysisType): Promise<HistoryRecord[]> {
  const d = await db()
  const all = type
    ? await d.getAllFromIndex('history', 'by-type', type)
    : await d.getAll('history')
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getRecord(id: string): Promise<HistoryRecord | undefined> {
  const d = await db()
  return d.get('history', id)
}

export async function deleteRecord(id: string): Promise<void> {
  const d = await db()
  await d.delete('history', id)
}

export async function clearAll(): Promise<void> {
  const d = await db()
  await d.clear('history')
}

export async function appendFollowUp(
  id: string,
  question: string,
  answer: string,
): Promise<void> {
  const d = await db()
  const rec = await d.get('history', id)
  if (!rec) return
  rec.followUps.push({ question, answer, at: Date.now() })
  await d.put('history', rec)
}

export async function countRecords(): Promise<number> {
  const d = await db()
  return d.count('history')
}
