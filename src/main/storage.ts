import { promises as fs } from 'fs'
import { dirname, join } from 'path'
import type { ZodType, ZodTypeDef } from 'zod'

/**
 * 原子寫入 JSON 檔案：先寫入同目錄暫存檔再取代目標檔，
 * 避免程式異常中斷造成資料半寫毀損。
 */
export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tempPath = join(
    dir,
    `.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`
  )
  const serialized = JSON.stringify(data, null, 2)
  await fs.writeFile(tempPath, serialized, 'utf-8')
  try {
    await fs.rename(tempPath, filePath)
  } catch {
    // Windows 若目標檔短暫被防毒或索引鎖定，退回覆寫並清理暫存檔
    await fs.writeFile(filePath, serialized, 'utf-8')
    await fs.unlink(tempPath).catch(() => undefined)
  }
}

export interface ReadJsonResult<T> {
  data: T
  recovered: boolean
}

/**
 * 讀取並以 zod 驗證本機 JSON；若檔案不存在或毀損，
 * 會先備份毀損檔案再回傳預設值，確保啟動不崩潰。
 */
export async function readValidatedJson<T>(
  filePath: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  fallbackFactory: () => T
): Promise<ReadJsonResult<T>> {
  let raw: string
  try {
    raw = await fs.readFile(filePath, 'utf-8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      return { data: fallbackFactory(), recovered: false }
    }
    return { data: fallbackFactory(), recovered: true }
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    const validated = schema.safeParse(parsed)
    if (validated.success) {
      return { data: validated.data, recovered: false }
    }
  } catch {
    // JSON 解析失敗，交由下方容錯恢復
  }

  // 將毀損檔案備份以便日後除錯，同時不阻礙使用者啟動
  const backupPath = `${filePath}.corrupt-${Date.now()}.bak`
  await fs.rename(filePath, backupPath).catch(() => undefined)
  const fallback = fallbackFactory()
  await atomicWriteJson(filePath, fallback).catch(() => undefined)
  return { data: fallback, recovered: true }
}
