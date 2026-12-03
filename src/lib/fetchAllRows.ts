type Page<T> = { data: T[] | null; error: { message: string } | null }

export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>,
): Promise<Page<T>> {
  const pageSize = 500
  const rows: T[] = []

  try {
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await fetchPage(from, from + pageSize - 1)
      if (error) return { data: null, error }
      rows.push(...(data ?? []))
      if (!data || data.length < pageSize) return { data: rows, error: null }
    }
  } catch (e) {
    // Lỗi mạng ném exception: trả về như lỗi thường để trang không kẹt ở "Đang tải…"
    return { data: null, error: { message: e instanceof Error ? e.message : 'Không kết nối được máy chủ' } }
  }
}
