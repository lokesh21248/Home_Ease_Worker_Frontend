export type WalletSnapshot = {
  availableBalance: number;
  pendingEarnings: number;
  withdrawnAmount: number;
  transactions: { id: string; title: string; amount: number; type: 'credit' | 'payout'; status: string }[];
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid wallet response');
  return value as Record<string, unknown>;
}

function unwrap(value: unknown): unknown {
  const envelope = record(value);
  if (envelope.status !== 'SUCCESS') throw new Error('Wallet request unsuccessful');
  return envelope.data;
}

function money(value: unknown, signed = false): number {
  if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Invalid wallet amount');
  if (!/^-?\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('Invalid wallet amount');
  const amount = Number(value);
  if (!Number.isFinite(amount) || Math.abs(amount) > Number.MAX_SAFE_INTEGER / 100 || (!signed && amount < 0)) {
    throw new Error('Invalid wallet amount');
  }
  return amount;
}

export function parseWalletSnapshot(summaryResponse: unknown, transactionsResponse: unknown): WalletSnapshot {
  const summary = record(unwrap(summaryResponse));
  if (summary.currency !== 'INR') throw new Error('Unexpected wallet currency');
  const rows = unwrap(transactionsResponse);
  if (!Array.isArray(rows)) throw new Error('Invalid wallet transactions');
  const ids = new Set<string>();
  const transactions = rows.map<WalletSnapshot['transactions'][number]>((value) => {
    const row = record(value);
    if (typeof row.id !== 'string' || !row.id || ids.has(row.id) ||
        typeof row.title !== 'string' || (row.type !== 'credit' && row.type !== 'payout')) {
      throw new Error('Invalid wallet transaction');
    }
    ids.add(row.id);
    const allowed = ['COMPLETED', 'INITIATED', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REVERSED', 'PENDING'];
    const status = typeof row.status === 'string' && allowed.includes(row.status) ? row.status : 'UNKNOWN';
    return { id: row.id, title: row.title, amount: money(row.amount), type: row.type, status };
  });
  return {
    availableBalance: money(summary.availableBalance, true),
    pendingEarnings: money(summary.pendingEarnings),
    withdrawnAmount: money(summary.withdrawnAmount),
    transactions,
  };
}

export function disabledWithdrawal(_amount: number): { success: boolean; message: string } {
  return { success: false, message: 'Withdrawals are unavailable until verified payouts are enabled.' };
}
