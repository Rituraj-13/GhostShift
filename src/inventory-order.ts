const collator = new Intl.Collator('en', {
  usage: 'sort',
  sensitivity: 'variant',
  numeric: true,
  ignorePunctuation: false,
  caseFirst: 'false',
});

export function inventoryOrder(a: string, b: string): number {
  const order = collator.compare(a, b);
  if (order !== 0 || a === b) return order;
  return a < b ? -1 : 1;
}
