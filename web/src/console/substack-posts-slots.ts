/** The posting day of the chartbook this page replaces: three Notes a day, in the reader of the page's own time zone. */
const SLOTS = [[9, 0], [11, 30], [14, 0]] as const;

/** The next free slot after `now`, given the times already taken. */
export function nextSlot(taken: Date[], now: Date): Date {
  const used = new Set(taken.map((d) => d.getTime()));
  for (let day = 0; ; day++) {
    for (const [h, m] of SLOTS) {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, h, m);
      if (at > now && !used.has(at.getTime())) return at;
    }
  }
}

/** A Date as an `<input type="datetime-local">` value, in local time. */
export function localInput(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
