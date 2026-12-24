import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { CustomHeader } from '../../components/CustomHeader';
import { PremiumCard } from '../../components/PremiumCard';
import { useApp } from '../../state/AppContext';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import { parseWalletSnapshot, type WalletSnapshot } from '../../services/walletReadOnly';

const formatMoney = (value: number) => '₹' + value.toFixed(2);

export const WalletScreen: React.FC = () => {
  const { worker, isAuthenticated } = useApp();
  const [snapshot, setSnapshot] = useState<{ owner: string; data: WalletSnapshot } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const owner = worker.userId || worker.id || '';
  const wallet = isAuthenticated && apiClient.hasSignedSession() && snapshot?.owner === owner ? snapshot.data : null;

  useEffect(() => {
    let active = true;
    const token = apiClient.getAuthToken();
    setSnapshot(null);
    setFailed(false);
    setLoading(true);
    if (!isAuthenticated || !owner || !token || !apiClient.hasSignedSession()) {
      setFailed(true);
      setLoading(false);
      return;
    }
    Promise.all([
      apiClient.get(API_ENDPOINTS.WALLET.BALANCE),
      apiClient.get(API_ENDPOINTS.WALLET.TRANSACTIONS),
    ]).then(([summary, transactions]) => {
      if (active && token === apiClient.getAuthToken() && apiClient.hasSignedSession()) {
        setSnapshot({ owner, data: parseWalletSnapshot(summary.data, transactions.data) });
      }
    }).catch(() => {
      if (active) setFailed(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [isAuthenticated, owner, refresh]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader title="Partner Wallet" subtitle="Earnings and transaction history" showBack />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.balanceCard}>
          <View style={styles.balanceTopRow}>
            <View>
              <Text style={styles.balanceLabel}>AVAILABLE BALANCE</Text>
              <Text style={styles.balanceAmount}>{wallet ? formatMoney(wallet.availableBalance) : '—'}</Text>
            </View>
            <TouchableOpacity style={styles.withdrawBtn} disabled={loading} onPress={() => setRefresh((n) => n + 1)}>
              <Ionicons name="refresh" size={16} color={colors.primary} />
              <Text style={styles.withdrawBtnText}>Refresh</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.walletMetaRow}>
            <View style={styles.walletMetaCol}>
              <Text style={styles.walletMetaLbl}>Total withdrawn</Text>
              <Text style={styles.walletMetaVal}>{wallet ? formatMoney(wallet.withdrawnAmount) : '—'}</Text>
            </View>
            <View style={styles.walletMetaCol}>
              <Text style={styles.walletMetaLbl}>Pending earnings</Text>
              <Text style={styles.walletMetaVal}>{wallet ? formatMoney(wallet.pendingEarnings) : '—'}</Text>
            </View>
          </View>
        </View>
        <PremiumCard style={styles.card}>
          <Text style={styles.sectionTitle}>Withdrawals unavailable</Text>
          <Text style={styles.sectionSub}>Bank transfers will be enabled after payout verification. No money is transferred from this screen.</Text>
        </PremiumCard>
        <PremiumCard style={styles.card}>
          <Text style={styles.sectionTitle}>Transaction history</Text>
          {loading ? <Text style={styles.sectionSub}>Loading wallet…</Text> :
            failed || !wallet ? <Text style={styles.sectionSub}>Wallet unavailable. Check your connection and refresh.</Text> :
            wallet.transactions.length === 0 ? <Text style={styles.sectionSub}>No transactions yet.</Text> :
            wallet.transactions.map((tx) => (
              <View key={tx.id} style={styles.txRow}>
                <View style={styles.txCenterCol}>
                  <Text style={styles.txTitle}>{tx.title}</Text>
                  <Text style={styles.txMeta}>{tx.status}</Text>
                </View>
                <Text style={[styles.txAmount, { color: colors.textPrimary }]}>{formatMoney(tx.amount)}</Text>
              </View>
            ))}
        </PremiumCard>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  balanceCard: {
    backgroundColor: colors.primary,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  balanceTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  balanceLabel: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.8)',
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  balanceAmount: {
    fontSize: 32,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    color: '#FFFFFF',
    marginTop: 2,
  },
  withdrawBtn: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: spacing.md,
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: spacing.xs + 3,
    borderRadius: borderRadius.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  withdrawBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  walletMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
  },
  walletMetaCol: {
    flex: 1,
    alignItems: 'center',
  },
  walletMetaDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  walletMetaLbl: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.8)',
  },
  walletMetaVal: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
  },
  card: {
    marginBottom: spacing.md,
  },
  bankHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bankIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bankDetailsCol: {
    flex: 1,
    marginLeft: spacing.md,
  },
  bankName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  bankAcc: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  primaryBankBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    gap: 4,
  },
  primaryBankText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  sectionSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
    marginBottom: spacing.md,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  txIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txCenterCol: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  txTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  txMeta: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  txRightCol: {
    alignItems: 'flex-end',
  },
  txAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
  txStatusPill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    marginTop: 2,
  },
  txStatusText: {
    fontSize: 9,
    fontWeight: '700',
    color: colors.primary,
  },
  emptyTransactions: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  emptySub: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
  },
});

export default WalletScreen;
