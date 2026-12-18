import { Heart, Plus, Shield } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Metrics, Panel } from './components.jsx';
import { add, money } from './data.js';
import { policyAnalytics } from './policyAnalytics.js';

const groupColors = { life: 'var(--p-gold)', health: '#375b83', general: '#e6bb6c', total: 'var(--p-navy)' };
const categoryStyle = {
  life: [Heart, 'Life and ULIP policies'],
  health: [Plus, 'Medical policies'],
  general: [Shield, 'Motor, accident, travel and other policies'],
};
const seriesColors = [groupColors.life, groupColors.total, groupColors.general, groupColors.health, '#98651b', '#8da3bc'];
const currencyAxis = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1,
});
const moneyTick = (amount) => currencyAxis.format(amount);
const chartMargin = { top: 10, right: 16, bottom: 4, left: 0 };
const tick = { fontSize: 12 };
const chartCursor = { fill: 'var(--p-gold-soft)' };

function ChartPanel({ title, description, empty, children }) {
  return <Panel title={title}>
    {description && <p>{description}</p>}
    {empty ? <p className="portal-empty">{empty}</p> : <div className="portal-policy-chart">
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </div>}
  </Panel>;
}

function CategoryChart({ groups }) {
  return <ChartPanel title="Policies by Category">
    <BarChart data={groups} margin={chartMargin} accessibilityLayer>
      <CartesianGrid stroke="var(--p-line)" vertical={false} />
      <XAxis dataKey="name" tick={tick} />
      <YAxis width={38} allowDecimals={false} tick={tick} />
      <Tooltip cursor={chartCursor} formatter={(count) => [count, 'Policies']} />
      <Bar dataKey="count" maxBarSize={58} radius={[5, 5, 0, 0]} isAnimationActive={false}>
        {groups.map(({ id }) => <Cell key={id} fill={groupColors[id]} />)}
      </Bar>
    </BarChart>
  </ChartPanel>;
}

function PolicyMix({ title, rows, doughnut = false }) {
  return <Panel title={title}>
    <div className="portal-policy-mix">
      <div className="portal-policy-chart">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={rows} dataKey="count" nameKey="name" outerRadius="90%" innerRadius={doughnut ? '57%' : 0}
              isAnimationActive={false}>
              {rows.map(({ name }, index) => <Cell key={name} fill={seriesColors[index]} />)}
            </Pie>
            <Tooltip formatter={(count) => [count, 'Policies']} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="portal-policy-legend">{rows.map(({ name, count }, index) => <li key={name}>
        <span className="portal-policy-legend-dot" style={{ backgroundColor: seriesColors[index] }} />
        <span>{name}</span><strong>{count}</strong>
      </li>)}</ul>
    </div>
  </Panel>;
}

function WaterfallTooltip({ active, payload }) {
  const step = payload?.[0]?.payload;
  if (!active || !step) return null;
  return <div className="portal-policy-tooltip"><strong>{step.name}</strong><p>{money(step.amount)}</p></div>;
}

function PremiumWaterfall({ steps, total }) {
  return <ChartPanel title="Annualised Premium Breakdown" description="Each category adds to the recurring annual total."
    empty={total === 0 && 'No recurring premium for the matching policies.'}>
    <BarChart data={steps} margin={chartMargin} accessibilityLayer>
      <CartesianGrid stroke="var(--p-line)" vertical={false} />
      <XAxis dataKey="name" tick={tick} />
      <YAxis tickFormatter={moneyTick} tick={tick} width={72} />
      <Tooltip cursor={chartCursor} content={<WaterfallTooltip />} />
      <Bar dataKey="base" stackId="premium" fill="transparent" maxBarSize={54} isAnimationActive={false} />
      <Bar dataKey="amount" stackId="premium" maxBarSize={54} isAnimationActive={false}>
        {steps.map(({ id }) => <Cell key={id} fill={groupColors[id]} />)}
      </Bar>
    </BarChart>
  </ChartPanel>;
}

export function PolicyOverview({ rows, dueSoonCount, activeGroup, children }) {
  const { groups, frequencies, insurerMix, waterfall, totalPremium } = policyAnalytics(rows);

  return <>
    <Metrics items={[
      ['Total Policies', rows.length],
      ['Recorded Cover / IDV', money(add(rows, ({ data }) => data.cover))],
      ['Annualised Premium', money(totalPremium), 'Recurring premiums only', undefined, 'green'],
      ['Due in the Next 30 Days', dueSoonCount, 'Based on recorded due dates'],
    ]} />
    <section className="portal-policy-categories">
      <h2>Insurance Overview by Category</h2>
      <div className="portal-policy-category-grid">
        {groups.map(({ id, label, count, premium }) => {
          const [Icon, description] = categoryStyle[id];
          return <article className="portal-metric portal-policy-category" key={id} data-active={id === activeGroup || undefined}>
            <div className="portal-policy-category-icon"><Icon size={19} aria-hidden="true" /></div>
            <div><h3>{label}</h3><small>{description}</small></div>
            <dl className="portal-policy-category-stats">
              <div><dt>Policies</dt><dd>{count}</dd></div>
              <div><dt>Annualised premium</dt><dd>{money(premium)}</dd></div>
            </dl>
          </article>;
        })}
      </div>
    </section>
    {children}
    {rows.length ? <div className="portal-grid">
      <CategoryChart groups={groups} />
      <PolicyMix title="Policy Share by Insurer" rows={insurerMix} />
      {frequencies.length ? <PolicyMix title="Payment Frequency" rows={frequencies} doughnut />
        : <Panel title="Payment Frequency"><p className="portal-empty">No payment frequencies recorded.</p></Panel>}
      <PremiumWaterfall steps={waterfall} total={totalPremium} />
    </div> : <Panel title="Policy Charts"><p className="portal-empty">No policies match the current filters.</p></Panel>}
  </>;
}
