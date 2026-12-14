import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { useDragDrop } from '../dragDrop'

describe('useDragDrop.moveItem', () => {
  it('swaps with the neighbour and ignores moves past the ends', () => {
    const list = ref(['a', 'b', 'c'])
    const cb = vi.fn()
    const { moveItem } = useDragDrop(list, cb)
    moveItem(0, 1)
    expect(list.value).toEqual(['b', 'a', 'c'])
    moveItem(2, -1)
    expect(list.value).toEqual(['b', 'c', 'a'])
    moveItem(0, -1)
    moveItem(2, 1)
    expect(list.value).toEqual(['b', 'c', 'a'])
    expect(cb).toHaveBeenCalledTimes(2)
  })
})
