// One read at a time of the same thing, and one more after it when it was
// asked for again meanwhile.
//
// A list is read again after every change to it (an order cancelled, an item
// listed). When a read of the same list is already on its way, the answer it
// brings may be from before the change: skipping the second read would leave
// the old list on screen (the cancelled order still there). So the second
// read is made once the first is done.

const reading = new Set<string>();
const askedAgain = new Set<string>();

export async function readInTurn(key: string, read: () => Promise<void>): Promise<void> {
  if (reading.has(key)) {
    askedAgain.add(key);
    return;
  }
  reading.add(key);
  try {
    do {
      askedAgain.delete(key);
      await read();
    } while (askedAgain.has(key));
  } finally {
    reading.delete(key);
    askedAgain.delete(key);
  }
}
