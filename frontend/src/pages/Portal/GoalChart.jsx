import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { money } from './data.js';

// Same order as CHART_COLORS: blue and gold pass the colour-blind separation check on the white panel.
const INVESTED = '#2b5c99';
const VALUE = '#b8862b';
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const numberOrNull = (value) => value == null || value === '' ? null : Number(value);

// Month points, oldest first. The current month uses today's AMFI valuation when every assigned investment has one.
export function goalPoints(history, assigned, today = new Date()) {
  const thisMonth = today.toISOString().slice(0, 7);
  const live = assigned.length > 0 && assigned.every((row) => row.valuation?.current_value != null);
  return [...(history ?? [])].reverse().map((row) => {
    const current = live && row.month.startsWith(thisMonth);
    return {
      month: row.month,
      label: monthLabel.format(new Date(row.month)),
      invested: numberOrNull(row.invested),
      value: current ? assigned.reduce((sum, item) => sum + Number(item.valuation.current_value), 0)
        : row.missing_count ? null : numberOrNull(row.statement_value),
      live: current,
      carried: !current && row.carried_count > 0,
    };
  });
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return <div className="portal-chart-tooltip">
    <strong>{point.label}</strong>
    <div><span style={{ color: INVESTED }}>●</span> Invested {point.invested == null ? 'not recorded' : money(point.invested)}</div>
    <div><span style={{ color: VALUE }}>●</span> Value {point.value == null ? 'unavailable' : money(point.value)}</div>
    {point.live && <small>Latest AMFI NAV</small>}
    {point.carried && <small>Includes an earlier statement value</small>}
  </div>;
}

export function GoalTrendChart({ points }) {
  if (!points.some((point) => point.invested != null || point.value != null)) return null;
  return <figure className="portal-goal-chart">
    <figcaption>Invested amount and month-end value</figcaption>
    <div style={{ width: '100%', height: 300 }}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 12, right: 24, bottom: 4, left: 8 }}>
          <CartesianGrid stroke="#e4e9f0" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#cfd8e3' }} tick={{ fill: '#53647c', fontSize: 12 }} />
          <YAxis width={64} tickLine={false} axisLine={false} tick={{ fill: '#53647c', fontSize: 12 }}
            tickFormatter={(value) => '₹' + compact.format(value)} domain={['auto', 'auto']} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: '#9aa8ba', strokeDasharray: '3 3' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 13, color: '#17243b' }} />
          <Line type="linear" dataKey="invested" name="Net invested" stroke={INVESTED} strokeWidth={2} connectNulls
            dot={{ r: 4, fill: INVESTED, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />
          <Line type="linear" dataKey="value" name="Month-end value" stroke={VALUE} strokeWidth={2} connectNulls
            dot={{ r: 4, fill: VALUE, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <p className="portal-muted">Months without a new statement repeat the latest earlier statement value.
      The current month uses the latest AMFI NAV when every assigned fund has one.</p>
  </figure>;
}
