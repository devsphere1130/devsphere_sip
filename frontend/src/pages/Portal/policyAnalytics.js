import { FREQUENCIES, POLICY_GROUP_LABELS, annualPremium, policyGroup } from './data.js';

export function policyAnalytics(rows) {
  const groups = Object.entries(POLICY_GROUP_LABELS).map(([id, label]) => ({
    id, label, name: label.replace(' Insurance', ''), count: 0, premium: 0,
  }));
  const byGroup = new Map(groups.map((group) => [group.id, group]));
  const insurers = new Map();
  const frequencies = new Map(FREQUENCIES.map((name) => [name, { name, count: 0 }]));

  for (const row of rows) {
    const { data } = row;
    const premium = annualPremium(row);
    const group = byGroup.get(policyGroup(row));
    group.count += 1;
    group.premium += premium;

    const name = data.insurer?.trim() || 'Insurer unavailable';
    const key = name.toLowerCase();
    const insurer = insurers.get(key) ?? { name, count: 0 };
    insurer.count += 1;
    insurers.set(key, insurer);
    const frequency = frequencies.get(data.frequency);
    if (frequency) frequency.count += 1;
  }

  const rankedByCount = [...insurers.values()].sort((a, b) => b.count - a.count);
  const insurerMix = rankedByCount.slice(0, 5);
  if (rankedByCount.length > 5) {
    insurerMix.push({ name: 'Other insurers', count: rankedByCount.slice(5).reduce((sum, item) => sum + item.count, 0) });
  }

  let totalPremium = 0;
  const waterfall = groups.map(({ id, name, premium }) => {
    const step = { id, name, base: totalPremium, amount: premium };
    totalPremium += premium;
    return step;
  });
  waterfall.push({ id: 'total', name: 'Total', base: 0, amount: totalPremium });

  return {
    groups, frequencies: [...frequencies.values()].filter(({ count }) => count > 0), insurerMix, waterfall, totalPremium,
  };
}
