// chrome.storage.sync limits each item to 8192 bytes, measured as the key plus the
// JSON-serialized value in UTF-8. Quotes in the config JSON are escaped again when a chunk is
// serialized, and non-ASCII text takes several bytes, so chunk by that measure, not by length.
const SYNC_ITEM_BUDGET = 8192 - 64 // headroom for the key ("sync_chunk_NN")
const utf8Length = (str) => new TextEncoder().encode(str).length

/** Split a string into pieces that each fit one chrome.storage.sync item. */
export function splitForSyncStorage(str, budget = SYNC_ITEM_BUDGET) {
  const chunks = []
  let start = 0
  while (start < str.length) {
    let end = Math.min(str.length, start + budget)
    while (utf8Length(JSON.stringify(str.slice(start, end))) > budget) {
      end = start + Math.max(1, Math.floor((end - start) * 0.8))
    }
    // Never split a UTF-16 surrogate pair
    if (end < str.length && /[\uD800-\uDBFF]/.test(str[end - 1])) end -= 1
    chunks.push(str.slice(start, end))
    start = end
  }
  return chunks
}
