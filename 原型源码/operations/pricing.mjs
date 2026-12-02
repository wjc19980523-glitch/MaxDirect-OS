// Amounts in the ledger are integer Australian cents. Blank is an unknown cost.
export function cents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function receivedCost(lines) {
  let total = 0;
  for (const line of lines) {
    const quantity = Number(line.actual);
    if (!Number.isSafeInteger(quantity) || quantity < 0) return null;
    if (!quantity) continue;
    const amount = cents(line.unitPrice);
    if (amount === null) return null;
    total += quantity * amount;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

